import java.nio.charset.StandardCharsets;
import java.util.Base64;
import com.jayway.jsonpath.JsonPath;
import net.minidev.json.JSONValue;

/** Exact reference dependency, synthetic data only. */
class SigmaJsonPathReference {
    private static final String DATA="""
        {"items":[{"name":"甲","visible":true,"kind":"text","n":0},{"name":"乙","visible":false,"kind":"text","n":10},{"name":"丙","visible":true,"kind":"image","n":8},{"name":"a&&b","visible":true,"kind":"image","n":1}],"meta":{"a.b":"点","zero":0,"ok":false}}
        """;
    private static void run(String id,String rule){
        String result;
        try{
            Object value=JsonPath.parse(DATA).read(rule);
            result=JSONValue.toJSONString(value);
        }catch(Exception e){result="\"\"";}
        System.out.println(id+"\t"+Base64.getEncoder().encodeToString(result.getBytes(StandardCharsets.UTF_8)));
    }
    public static void main(String[] args) {
        run("field","$.items[0].name");
        run("zero","$.meta.zero");
        run("false","$.meta.ok");
        run("negative-index","$.items[-1].name");
        run("union","$.items[0,2].name");
        run("slice","$.items[0:2].name");
        run("wildcard","$.items[*].name");
        run("recursive","$..name");
        run("quoted-dot","$.meta['a.b']");
        run("literal-filter","$.items[?(@.n>=8)].name");
        run("compound-or","$.items[?(@.visible==true || @.n>=8)].name");
        run("compound-nested","$.items[?(@.visible==true && (@.kind=='text' || @.n>=8))].name");
        run("quoted-operator","$.items[?(@.name=='a&&b')].name");
        run("missing","$.meta.missing");
    }
}
