import org.seimicrawler.xpath.JXDocument;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.List;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.xpath.XPathFactory;
import javax.xml.xpath.XPathNodes;
import org.w3c.dom.Node;

// Synthetic XHTML only. Compare the pinned Sigma dependency with standard
// JVM XPath 1.0; this is deliberately not a browser end-to-end certification.
class SigmaXPathReference {
    static String encode(String v){return Base64.getEncoder().encodeToString(v.getBytes(StandardCharsets.UTF_8));}
    public static void main(String[] args) throws Exception {
        String html="<html><body><div class='row'><a href='/one'>甲<span>上</span></a><a href='/two'>乙</a></div><div class='row'><a href='/three'>丙</a></div></body></html>";
        String[][] cases={
            {"text","//a/text()"},{"attribute","//a/@href"},{"first-per-parent","//a[1]/text()"},
            {"last-per-parent","//a[last()]/text()"},{"contains","//a[contains(@href,'two')]/text()"},
            {"equals","//a[text()='乙']/text()"},{"sibling","//a[1]/following-sibling::a/text()"},
            {"parent","//a[@href='/two']/parent::div/@class"},{"count","count(//a)"},
            {"union","//a[2]/text() | //a[1]/text()"},{"global-first","(//a)[1]/text()"},
            {"string","string(//a[1])"},{"element-shape","//a[@href='/one']"}
        };
        var jx=JXDocument.create(html);
        var factory=DocumentBuilderFactory.newInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities",false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities",false);
        var dom=factory.newDocumentBuilder().parse(new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
        var xpath=XPathFactory.newInstance().newXPath();
        for (String[] row:cases) {
            List<String> upstream=new ArrayList<>(), standard=new ArrayList<>();
            try{for(var node:jx.selN(row[1]))upstream.add(node.asString());}
            catch(Exception e){upstream.add("[unsupported]");}
            try {
                Object result=xpath.evaluateExpression(row[1],dom).value();
                if(result instanceof XPathNodes nodes) for(Node n:nodes)standard.add(n.getTextContent());
                else if(result instanceof Double n && n==Math.rint(n))standard.add(Long.toString(n.longValue()));
                else standard.add(String.valueOf(result));
            }catch(Exception e){standard.add("[unsupported]");}
            System.out.println(row[0]+"\t"+encode(row[1])+"\t"+encode(String.join("\n",upstream))+"\t"+encode(String.join("\n",standard)));
        }
    }
}
